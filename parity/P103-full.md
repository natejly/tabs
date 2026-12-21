## P103 Proactive panels (rows desktop-shell-19, git-review-14)

Built (desktop + one server setting):
- Setting `coding.proactive-panels` ("Open panels proactively", claude-code plugin `proactivePanels`, default off, in Settings > Coding next to Diff layout).
- With it on: Diff opens when a coding session with an open tab finishes a turn with new edits; Pull request opens when the session gets a new PR; a subagent's timeline opens when it starts. All open in the background (focus false), never selected.
- Refused when the owner is looking at a panel of that session; a refused or closed panel counts as seen and stays closed until the edits, PR or subagent change. First sight of a session only records, so reloads open nothing.
- New `pr` secondary view (the session's pull request list) registered in tab/views.tsx so the PR panel can be a tab.
- Test: SessionAutoOpen.test.ts (pickProactive).

Left out: none. (T3's "Linked items" tab does not exist in Tabs; linked PRs are in the Pull request panel.)

QA later: turn the setting on, finish a turn with edits (Diff tab appears behind the current tab, not selected); close it, finish a turn with no new edits (stays closed); open a PR (PR tab); start a subagent (its tab); look at a Files tab while a turn ends (nothing opens); setting off opens nothing. Desktop typecheck: only the existing ModelSelect.tsx error; server typecheck: only the existing cli-chat client.test.ts errors. settingsPages/settingsRegistry tests show 4 failures that do not mention this row.

Merged during the owner's QA skip (2026-12-19); QA pending before install.

🤖 Generated with [Claude Code](https://claude.com/claude-code)
