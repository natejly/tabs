## P102 (second pass): coding right panel "+", per-file scroll, saved maximized state, click-to-preview

Built in this pass (desktop only):
- desktop-shell-11: a "+" in the coding session header lists every surface (Files, Diff, Terminal, Subagents, Pull request, Issue, Workflow run, Device); a surface that cannot open is greyed with the reason under it. Registry `registerPanelSurface` (plugins/claude-code/tab/surfaces.ts) so later packages add their kind. Maximized state is now saved with the layout and restored after a restart.
- terminal-files-33: each file remembers its scroll position per session (fileScroll.ts); single click on a file in the Files tree now opens the reusable preview tab (double-click keeps it).
- desktop-shell-17: already built in #1566 (verified in code).

Left out:
- desktop-shell-11 (Issue and Workflow run tab bodies): reason 4, P79 (Issues) and P82 (workflows) have no merged PR. Their "+" rows exist as greyed placeholders that light up when those packages register a `issue` / `workflow` tab kind.
- desktop-shell-11 (maximized saved per session): saved window-wide with the Stage layout, not per session, because the Stage holds one layout for all Bots.

Settings added: none.

QA later: "+" menu reasons (non-git folder, no subagent, Dev mode off); click then double-click a file in Files; scroll a file, switch tabs, come back; maximize the Stage, quit, reopen (stays maximized). Desktop typecheck: only the existing ModelSelect.tsx(45,27) error. Tests: panelSurfaces.test.ts, stage.test.ts (the old "full never persisted" assertion changed on purpose).

Merged during the owner's QA skip (2026-12-19); QA pending before install.

🤖 Generated with [Claude Code](https://claude.com/claude-code)
