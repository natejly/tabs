# Threads, projects and navigation: verified (2026-12-19)

Corrected rows: 0 (status). Wording tightened on 48 and 11. Counts: have 9, partial 34, missing 19, cut 0, not_applicable 3.

| id | name | final status | checked by verifier |
|---|---|---|---|
| threads-projects-01 | Sidebar lifecycle sections | partial | N |
| threads-projects-02 | Thread row status pills | partial | N |
| threads-projects-03 | Customizable thread rows | missing | N |
| threads-projects-04 | Start a thread | partial | Y (NewTabCoding: only Current checkout / New worktree) |
| threads-projects-05 | No-project scratch threads | have | Y scratch.ts git init on scratch branch |
| threads-projects-06 | Unsent drafts in the sidebar | partial | Y composerDrafts not listed |
| threads-projects-07 | Background start and send-and-next | missing | N |
| threads-projects-08 | Same prompt, several models | missing | N |
| threads-projects-09 | Project and environment filter | partial | Y only title/branch/engine text filter (SessionsPanel:42) |
| threads-projects-10 | Thread search in the sidebar | have | Y SessionsPanel full-text hits, e2e feat-code-import-search |
| threads-projects-11 | Command palette | partial | Y api.search kinds exclude coding sessions; only 3 recent sessions on empty box |
| threads-projects-12 | Palette action catalog | partial | N |
| threads-projects-13 | Add a project | partial | Y no clone route (git clone only in botcomputer exec) |
| threads-projects-14 | Go to file and project content search | partial | N |
| threads-projects-15 | Find in the current thread | missing | Y no find in tab/Transcript or keys |
| threads-projects-16 | Thread menu | partial | Y no ContextMenu in sessions/*.tsx |
| threads-projects-17 | Multi-select and bulk actions | partial | N |
| threads-projects-18 | Pin and drag to reorder | partial | N |
| threads-projects-19 | Settle a thread | partial | Y settle disabled while live |
| threads-projects-20 | Automatic settlement | missing | Y no autoSettle; finish.ts pollPrs sets phase only |
| threads-projects-21 | Snooze | missing | Y only recovery.ts update banner |
| threads-projects-22 | Archive | partial | N |
| threads-projects-23 | Undo sidebar actions | partial | Y settle Undo toast only |
| threads-projects-24 | Working section | have | Y ActiveSessions chips |
| threads-projects-25 | Thread groups | missing | N |
| threads-projects-26 | Group by project | missing | N |
| threads-projects-27 | Project grouping across checkouts | missing | N |
| threads-projects-28 | Thread titles | have | Y autotitle.ts, RenameTitle |
| threads-projects-29 | Read / unread state | partial | Y no unread/seenAt in claude-code plugin |
| threads-projects-30 | Move thread / recover missing folder | partial | N |
| threads-projects-31 | Continue on another machine | partial | N |
| threads-projects-32 | Fork a thread | have | Y routes.handoff.ts /sessions/:id/fork |
| threads-projects-33 | Lineage and merge back | partial | N |
| threads-projects-34 | Portable handoff context | have | Y handoff.ts fenced digest |
| threads-projects-35 | Migration of older (V1) threads | not_applicable | N |
| threads-projects-36 | Import from other agents | have | Y routes.import.ts /import/adopt |
| threads-projects-37 | Welcome page (first run) | partial | N |
| threads-projects-38 | Triage an issue | not_applicable | N |
| threads-projects-39 | Link a pull request | partial | Y no link/unlink route |
| threads-projects-40 | Open a thread beside the current one | have | Y openCode beside on Cmd-click |
| threads-projects-41 | Side chats | partial | N |
| threads-projects-42 | Thread pop-out windows | missing | N |
| threads-projects-43 | Usage-limit recovery | have | Y resume-now route |
| threads-projects-44 | Keybinding rules and file | missing | Y fixed APP_CHORDS |
| threads-projects-45 | Keybindings settings page | partial | N |
| threads-projects-46 | Default shortcut set | partial | N |
| threads-projects-47 | Jump between threads and turns | partial | N |
| threads-projects-48 | Recent-thread switcher | missing | Y stage.ts keeps mru but Ctrl+Tab steps strip order (Stage.tsx:255) |
| threads-projects-49 | Back / forward and reopen closed tab | partial | Y Mod+[ ] chords are web-tab only |
| threads-projects-50 | Full keyboard navigation | partial | Y no F2/F6 in keynav |
| threads-projects-51 | Sidebar chrome | partial | N |
| threads-projects-52 | Project settings | partial | Y CodeRepo fields |
| threads-projects-53 | Per-project defaults | partial | Y CodeRepo has no model/mode defaults |
| threads-projects-54 | Settings scope and inheritance | missing | N |
| threads-projects-55 | Project actions (scripts) | missing | Y no scripts field on CodeRepo |
| threads-projects-56 | t3.json project file | missing | Y no repo config read |
| threads-projects-57 | Multi-repository projects | missing | N |
| threads-projects-58 | Custom worktree layout commands | missing | N |
| threads-projects-59 | Worktree settings and cleanup | partial | N |
| threads-projects-60 | Scheduled tasks and webhooks | partial | N |
| threads-projects-61 | Agent and CLI control | partial | Y outside.ts has 7 tools |
| threads-projects-62 | Milestone event stream | missing | N |
| threads-projects-63 | Thread tags | missing | N |
| threads-projects-64 | Machine load warning | partial | N |
| threads-projects-65 | Platform keyboard extras | not_applicable | N |
