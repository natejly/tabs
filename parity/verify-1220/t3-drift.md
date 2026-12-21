# T3 Code drift since the parity inventory

Fetch: `git fetch origin` in refs/t3code succeeded. Default branch: origin/main.
Range: 338f08bc9e (2026-12-19 19:00 -0800) .. origin/main (tip bad5d26a5b). Tabs checked at build commit 68a506a21 (git objects only).
Method note: 491 commits, nearly all one-line `fix(...)` commits. Classified from commit subjects, with Tabs spot-checked by grep at 68a506a21. Diffs were not read one by one. Verdicts on micro-fixes are group-level and marked UNSURE where the Tabs code path was not inspected.

## Counts
- Total commits: 491 (no merge commits).
- By prefix: fix 372, perf 96, test 11, feat 10, refactor 1, chore 1.
- Ignored as internal (counted only): 96 perf, 11 test, 1 refactor, 1 chore, plus about 40 fix commits that are locks/races/serialization in T3-only subsystems (desktop updater, relay tunnel, ACP registry, secret providers, worktree leases). About 150 commits ignored in total.
- User-facing: 10 feat, about 330 fix, grouped below into 26 lines.
- Of the 26 lines: COVERED 5, NEW_GAP 3, NOT_APPLICABLE 12, UNSURE 6.

## Features (10 feat commits)
1. Agents can list archived threads (t3_thread_list), 515803e606: UNSURE. Tabs has the list_sessions tool (packages/server/src/plugins/claude-code/outside.ts:89), but no archived-session listing was found there. NEW_GAP candidate: a flag on list_sessions to include archived sessions.
2. Agents can rename an environment (t3_environment_preferences_update), e973890169: NOT_APPLICABLE. T3 multi-environment concept; no Tabs equivalent.
3. Secret added to a message from the composer, 431cfeb14f: COVERED on desktop (packages/desktop/src/renderer/src/components/usePastedSecrets.tsx:28 saves pasted secrets from the composer). iOS: UNSURE (iOS defers vault cards to the Mac, ios/Boathouse/Views/Parity/SettingsPagesView.swift:357).
4. Desktop notifications can skip finished turns, 13df8580d6: COVERED. CODE_NOTIFY_MODES = all/needs/off (packages/protocol/src/codeNote.ts:25); "needs" skips finished turns. Exposed at packages/server/src/plugins/claude-code/store.ts:47.
5. Mobile: pin, settle and snooze a whole thread group, 704a041d1c: NEW_GAP on iOS. Desktop has snooze and thread groups (packages/desktop/src/renderer/src/plugins/claude-code/sessions/SessionsPanel.tsx:2,81), but the iOS grep found no snooze or group actions. Tabs would need pin/snooze/settle actions on a group row in the iOS sessions list.
6. Mobile: open a chat file link in the thread's diff, e5bfba75e0: NEW_GAP on iOS. Desktop has it (CodeSessionTab.tsx:436, openDiff). iOS would need file-link taps to route to the session diff.
7. Mobile: empty Scheduled tasks screens offer example tasks, 6d840bd2e1: UNSURE. No example-task empty state found in iOS Parity.swift or WorkflowsView.swift; desktop AddRoutine.tsx not inspected for examples.
8. Mobile: unload the environment's speech model from Voice settings, 53c00a40b5: UNSURE. Desktop has "Unload the speech model when idle" (packages/desktop/src/renderer/src/plugins/voice/SettingsVoice.tsx:140), not a manual unload button. iOS Voice settings not checked.
9. Mobile: "Suggest next prompt" switch in Settings > Threads, 202d1247e8: UNSURE. Desktop has a Prompt suggestions toggle (CcStartOptions.tsx:72). iOS toggle not found.
10. Mobile: MCP gateway switch in Labs, a18bb574b5: NEW_GAP on iOS. Desktop has it (packages/desktop/src/renderer/src/pages/SettingsLabs.tsx:46, packages/protocol/src/settings-registry.ts:210). No iOS counterpart found.

## Changed behaviour and notable fixes (grouped)
11. Terminal link detection for spaced file paths in compiler, linter and tool output (about 45 terminal-ghostty and terminal commits: PowerShell, valgrind, groff, mandoc, cpplint, Docker lint, and others): NOT_APPLICABLE. T3 has its own Ghostty terminal link parser. Tabs uses xterm (packages/desktop/src/renderer/src/plugins/claude-code/tab/TermPane.tsx:70) with no equivalent parser.
12. Attachment text extraction fixes (ODT, DOCX, RTF, PPTX, XLSX, EPUB, M4A, notebook and CSV previews; about 55 commits): UNSURE. Tabs previews office files externally (packages/desktop/src/main/officeExternal.ts:5) and has a server-side archive/EPUB look (api.ts:540). It has no ODT or notebook text pipeline of T3's kind, so these fixes mostly do not carry over.
13. Attachments up to 2 GiB on direct LAN connections, 9655c02e2f: UNSURE. Tabs caps browser uploads at 25 MB (packages/server/src/plugins/boathouse-browser/upload.ts:9). Chat attachment limits not found. Different model.
14. Escape during IME composition no longer stops the turn, 2cd53f0012: COVERED (packages/desktop/src/renderer/src/components/Composer.tsx:721-722 checks isComposing).
15. macOS zsh terminals start as login shells and read ~/.zprofile, 7ec969f9b0: UNSURE. Tabs daemon shell runs `-lc` (packages/daemon/src/shell.ts:21). Interactive terminal tab not inspected.
16. Forks and side chats no longer inherit the source's rewind, limit recovery and Active anchor, 6bdb7f014a: COVERED in spirit. Tabs rewind clears fork state (packages/server/src/plugins/claude-code/rewind.ts:19). A repeated /btw side chat (a299781874, 4cd2f0fcee) was not checked on desktop.
17. Turn diffs no longer include other threads' or prior edits in shared worktrees (1fefa5afea, 5958330c20, 08808dccee): UNSURE. Needs a check of Tabs per-turn diff logic; likely applicable.
18. Git and worktree fixes (multi-repo worktree branch names, branch switch refused from a subfolder or symlink, review branch from the fetched ref, submodule handoff, force-added ignored files on revert, staged ignored files on commit; about 15 commits): NOT_APPLICABLE for multi-repo and "thread folder" layouts, which Tabs lacks. The revert/commit ignored-file edge cases are UNSURE and may be relevant.
19. Source-control host fixes (GitLab, Forgejo, Azure DevOps, Bitbucket, Jira, Linear, TanStack Source, Cursor origin; about 20 commits): NOT_APPLICABLE. Tabs does not integrate those trackers.
20. Locale and number formatting (decimal commas, localized durations, token counts, byte sizes, Turkish I, RTL titles; about 25 commits): UNSURE. Tabs has i18n and about 88 Intl/toLocale call sites, but the specific decimal-comma and digit cases were not checked. Low priority.
21. Command palette and search fixes (exact-match-first project icons and mentions, command palette latest-activity time, Keybindings search by label, full-width punctuation completion): NOT_APPLICABLE for T3 composer completion specifics. Keybinding label search is UNSURE.
22. Mobile-nitro (T3 React Native client) fixes, about 25 commits: NOT_APPLICABLE. Tabs iOS is a native SwiftUI app, a different code base.
23. Desktop shell fixes (WSL terminal, WSLg screenshot paste, update install, dev-app deep link, telemetry setting, preview .dmg): NOT_APPLICABLE. Windows/WSL and T3's release process. Tabs is Mac only.
24. Server and CLI install fixes (t3 launcher symlink detection, standalone CLI repair, service update recovery, IPv6 host literals, update refusal for large database migrations): NOT_APPLICABLE. T3 packaging and release process.
25. Usage and cost estimates (zstd transcripts, alias_of pricing, Antigravity, Cursor percent used, OpenCode spend, ACP per-turn usage): NOT_APPLICABLE for Antigravity, Cursor and ACP. Usage estimation for Claude is UNSURE.
26. Provider/agent runtime fixes (failed Claude command exit code, Claude startup not blocked by Chrome detection, provider handoff keeps Read/Grep/MCP tool calls, Codex MCP env/header handling, fx subagents stop on Stop, scheduled run recovery after a provider error): NOT_APPLICABLE for Codex and fx handoff. The Claude startup and exit-code items are UNSURE.

## Priority for the owner
NEW_GAP (iOS only): group pin/settle/snooze (5), file link to diff (6), MCP gateway switch (10).
UNSURE worth a real check: archived listing in list_sessions (1), per-turn diff isolation in shared worktrees (17), macOS zsh login shell in the terminal tab (15), iOS example scheduled tasks (7).
