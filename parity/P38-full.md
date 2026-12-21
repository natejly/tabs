## P38 Send variants (full)

### Rows built
- threads-projects-07 / composer-chat-44 (send-and-next, background start): start box `Cmd+Enter` or `Cmd+Alt+Enter` starts the session in the background (toast with Open) and leaves the box set up for the next prompt (same project, workspace mode, engine). In a session's composer `Cmd+Alt+Enter` always, and `Cmd+Enter` when idle (while running it stays "send now"), sends and opens the start box primed with that session's project, engine and model.
- threads-projects-08 / composer-chat-44 (same prompt, several models): shift-click models in the start box picker to add them (chip shows +N); Enter starts one session per pick, each in its own worktree, all put in one named session group (P39 groups) from the prompt's first line.

### Left out
None.

### Settings added
None.

### QA should check later
- Real fan-out with 2+ engines: worktrees created, group shown in the sidebar, attachments ride with the first session only.
- Background start toast Open action; Cmd+Enter in start box when a slash picker is open (picker keeps Enter).
- Session `Cmd+Enter` idle opens the start box on the right Bot.
- Typecheck: only ModelSelect.tsx(45,27) error, already on origin/build.

Merged during the owner's QA skip (2026-12-19); QA pending before install.

🤖 Generated with [Claude Code](https://claude.com/claude-code)
