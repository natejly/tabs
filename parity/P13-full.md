# P13 Start-thread options and thread lineage (second pass, feat/parity-p13-rest)

First pass (#1530) built worktree start and a running count. This pass checked the code against the five rows and built the rest.

## Rows built in this pass
- threads-projects-04 (start a thread): the start box keeps its typed text as a draft on this device until a session starts (background draft); "New session on <branch>" starts an idle session in an existing worktree from Details and from ⌘K (no new worktree); the project picker for a new session is the existing ⌘K "New session in…" list, and last model, engine and project were already remembered.
- threads-projects-09 (project and environment filter): Sessions list has Project and Computer selects (shown when there is more than one of each), kept on this device. The filter also narrows unsent drafts and search hits.
- threads-projects-30 (move thread, recover folder): `POST /sessions/:id/project` moves an idle session to another project's folder or to a fresh scratch folder (no project); Claude Code's transcript is copied into the new folder's project dir so the conversation resumes; the old worktree and branch stay on disk. Details > "Move to project…". When the folder is gone, sending is refused (409) and the tab shows a banner with Check again, Change project folder and Continue without project (`GET /sessions/:id/folder`).
- threads-projects-33 (lineage and merge back): Details > Lineage is "Related sessions" with the count of every related session and a running count; it lists parent, forks, helpers and side chats; "Merge back to source conversation" (forks) / "Add this reply to the chat it came from" (side chats) sends the last reply to the source session as an owner message (`POST /sessions/:id/merge-back`). Linked machines: all `/sessions/:id/*` calls are relayed to the owning server already, so lineage and merge back follow.
- threads-projects-41 (side chats): `/side <question>` or `/btw <question>` in a coding session, Details "Ask in side chat", and ⌘K "Ask in side chat…" (selected transcript text starts the question). The side chat is a new session in the same folder, engine, model and permission step, started from the parent's fenced record (the @session digest), hidden from the Sessions list (`?side=1` lists them), listed in the parent's Lineage, never owns the parent's worktree, and told to treat the folder as read-only. Merge back brings a reply into the parent.

## Rows left out
None.

## Notes and decisions
- A side chat shares its parent's folder on purpose, so control.ts exempts side chats from the one-live-worker-per-folder refusal (both directions). Its read-only rule is its brief, not a sandbox: it inherits the parent's permission step, never broader.
- Per-project settings link and "Add project" entry inside the project filter were not built (the Sessions list has no such menu; Settings > Projects and the start box cover them).
- Mod+Shift+N is the new-note chord, so "start in the current project" is the ⌘K row, not a chord.

## Settings added
None. Local storage keys: `boathouse.start-draft`, `ss-project`, `ss-machine`.

## QA later
- Start box: type, switch to another tab and back (draft stays); start clears it.
- Details of a worktree session: "New session on <branch>" opens an idle session on the same cwd.
- Side chat via /side, /btw, Details and ⌘K with a selection; it must not appear in the list, must appear in the parent's Related sessions, and merging back must send its reply to the parent.
- Move an idle Claude Code session to another project and send a message: it must resume the same conversation (transcript copy), not start fresh. Codex resumes by thread id.
- Delete the folder of an idle session: banner appears within 10 s, Check again, Change project folder and Continue without project all work; send is refused meanwhile.
- Project and Computer filters with sessions in two projects and on a linked computer.
- Electron, packaged app and a real Claude/Codex run were not exercised; only the fake agent in unit tests.
