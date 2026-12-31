# Coding sessions

[Guide](README.md) · Previous: [importing](import-chrome.md) · Next: [the Bot's computer](computer.md)

Press Ctrl+Shift+C, or **Show all** beside Coding sessions on the New tab. Choose a folder and computer, an agent (Claude Code, Codex and others), a permission level, and say what to build. A Bot can also start sessions for you.

- **Permission levels**: Supervised, Auto-accept edits, Auto, Full access. Full access turns off the cards for that session; see [permissions](permissions.md). Set the default for new sessions in **Settings > Sessions > Permissions**.
- **Worktrees** keep a session apart from your checkout. `.worktreeinclude` copies ignored files such as `.env` into a new one, project commands need your approval first, and each gets its own `TABS_PORT`.
- **Which computer**: turn on **Settings > Serving > Computers for coding** to have Tabs pick one for new sessions, among those that have the project. Put your computers in order and give each a limit: Tabs fills the first, then the next, or picks the least busy. A **load profile** is such a list with its own hours, for example overnight. A computer that you or a Bot names is always used, and **Auto** in the start box picks also with the switch off. When every computer is at its limit, Tabs says so and starts nothing. A computer without its own Tabs server cannot make worktrees, so it only gets sessions that work in the project folder. Workflow steps stay off linked servers.
- **Beside a session**: files, changes, servers, helpers and terminals. Point at something on a web page to send it to the session.
- **Pages in a session**: an agent can answer with a small live page, such as a chart or a mock-up, with pictures from its folder. It runs in a sandbox with no network, and the agent can check how it looks first.
- **Message box**: Up recalls earlier messages, a large paste becomes a file, Stop pauses queued messages until you press **Resume**.
- **In Claude's or Codex's own app**: Claude Code and Codex sessions are real ones, kept where those programs keep theirs. **Open in Claude** or **Open in Codex**, in a session's menu and beside it, opens the same conversation there. The app must be on the computer that has the session. Between turns Tabs ends its side first, so two apps never write to one conversation; a message in Tabs continues it here. Sessions under a named account cannot be opened this way. **Copy > Terminal command** gives the command that continues it in a terminal.
- **Sessions survive a restart**, and can move to another computer with their conversation.
- Pull requests and issues are at the top of the coding start screen. A review guide is written only when you ask.

From a terminal, `tabs .` opens a session in the current folder. See [the `tabs` command](../cli.md).
