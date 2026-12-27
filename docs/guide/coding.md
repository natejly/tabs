# Coding sessions

[Guide](README.md) · Previous: [importing](import-chrome.md) · Next: [the Bot's computer](computer.md)

Press Ctrl+Shift+C, or **Show all** beside Coding sessions on the New tab. Choose a folder and computer, an agent (Claude Code, Codex and others), a permission level, and say what to build. A Bot can also start sessions for you.

- **Permission levels**: Supervised, Auto-accept edits, Auto, Full access. Full access turns off the cards for that session; see [permissions](permissions.md). Set the default for new sessions in **Settings > Connections > Claude Code**.
- **Worktrees** keep a session apart from your checkout. `.worktreeinclude` copies ignored files such as `.env` into a new one, project commands need your approval first, and each gets its own `TABS_PORT`.
- **Beside a session**: files, changes, servers, helpers and terminals. Point at something on a web page to send it to the session.
- **Pages in a session**: an agent can answer with a small live page, such as a chart or a mock-up, with pictures from its folder. It runs in a sandbox with no network, and the agent can check how it looks first.
- **Message box**: Up recalls earlier messages, a large paste becomes a file, Stop pauses queued messages until you press **Resume**.
- **Sessions survive a restart**, and can move to another computer with their conversation.
- Pull requests and issues are at the top of the coding start screen. A review guide is written only when you ask.

From a terminal, `tabs .` opens a session in the current folder. See [the `tabs` command](../cli.md).
